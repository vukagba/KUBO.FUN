export const KUBO_CHAIN_CONFIG = {
  mainnet: {
    rpcUrl: process.env.NEXT_PUBLIC_STARKNET_RPC_URL || "https://api.zan.top/public/starknet-mainnet/rpc/v0_10",
    strk: "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d",
    usdc: "0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb",
    ekuboCore: "0x00000005dd3D2F4429AF886cD1a3b08289DBcEa99A294197E9eB43b0e0325b4b",
    ekuboPositions: "0x02e0af29598b407c8716b17f6d2795eca1b471413fa03fb145a5e33722184067",
    ekuboPositionsNft: "0x07b696af58c967c1b14c9dde0ace001720635a660a8e90c565ea459345318b30",
    pragmaOracle: "0x02a85bd616f912537c50a49a4076db02c00b29b2cdc8a197ce92ed1837fa875b",
  },
} as const;

export type KuboChainId = "mainnet";
