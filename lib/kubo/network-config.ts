export const KUBO_CHAIN_CONFIG = {
  mainnet: {
    strk: "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d",
    usdc: "0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb",
    ekuboCore: "0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b",
    ekuboPositions: "0x02e0af29598b407c8716b17f6d2795eca1b471413fa03fb145a5e33722184067",
    ekuboPositionsNft: "0x07b696af58c967c1b14c9dde0ace001720635a660a8e90c565ea459345318b30",
  },
  sepolia: {
    strk: "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d",
    usdc: "0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343",
    ekuboCore: "0x0444a09d96389aa7148f1aada508e30b71299ffe650d9c97fdaae38cb9a23384",
    ekuboPositions: "0x06a2aee84bb0ed5dded4384ddd0e40e9c1372b818668375ab8e3ec08807417e5",
    ekuboPositionsNft: "0x04afc78d6fec3b122fc1f60276f074e557749df1a77a93416451be72c435120f",
  },
} as const;

export type KuboChainId = keyof typeof KUBO_CHAIN_CONFIG;
