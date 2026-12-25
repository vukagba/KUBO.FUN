"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Store } from "@starknet-io/get-starknet-discovery";
import type {
  WalletWithStarknetFeatures,
} from "@starknet-io/get-starknet-wallet-standard/features";
import type {
  StarknetWalletAccount,
} from "@starknet-io/get-starknet-wallet-standard";

let browserStore: Store | null = null;
let browserStorePromise: Promise<Store> | null = null;

// Keep wallet discovery out of the initial app bundle. Load it only after the
// first page paint, or immediately when a visitor opens the wallet selector.
function getBrowserStore(): Promise<Store> {
  if (browserStore) return Promise.resolve(browserStore);
  if (!browserStorePromise) {
    browserStorePromise = import("@starknet-io/get-starknet-discovery")
      .then(({ createStore }) => {
        browserStore = createStore();
        return browserStore;
      })
      .catch((error: unknown) => {
        browserStorePromise = null;
        throw error;
      });
  }
  return browserStorePromise;
}

type WalletContextValue = {
  wallets: WalletWithStarknetFeatures[];
  wallet: WalletWithStarknetFeatures | null;
  account: StarknetWalletAccount | null;
  connecting: boolean;
  error: string;
  connectWallet: (wallet: WalletWithStarknetFeatures, silent?: boolean) => Promise<void>;
  disconnectWallet: () => Promise<void>;
  refreshWallets: () => void;
  clearError: () => void;
};

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState<WalletWithStarknetFeatures[]>([]);
  const [wallet, setWallet] = useState<WalletWithStarknetFeatures | null>(null);
  const [account, setAccount] = useState<StarknetWalletAccount | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const autoReconnectAttempted = useRef(false);
  const SAVED_WALLET_KEY = "kubo-connected-wallet";
const MAINNET_CHAIN = "starknet:0x534e5f4d41494e";

function assertMainnetAccount(account: StarknetWalletAccount) {
  const activeChain = account.chains?.[0]?.toLowerCase();
  if (activeChain !== MAINNET_CHAIN) {
    throw new Error("KuboFun supports Starknet Mainnet only. Switch your wallet to Mainnet and reconnect.");
  }
}

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    // Give the page time to render before downloading wallet discovery code.
    const timer = window.setTimeout(() => {
      void getBrowserStore()
        .then((discovery) => {
          if (cancelled) return;
          setWallets(discovery.getWallets());
          unsubscribe = discovery.subscribe((foundWallets) => {
            setWallets([...foundWallets]);
          });
          discovery._refreshInjectedWallets();
        })
        .catch(() => {
          // Wallet discovery is optional until the visitor chooses to connect.
        });
    }, 1200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (!wallet) return;

    const unsubscribe = wallet.features["standard:events"].on(
      "change",
      ({ accounts }) => {
        const nextAccount = accounts?.[0] ?? null;
        if (nextAccount && nextAccount.chains?.[0]?.toLowerCase() !== MAINNET_CHAIN) {
          setError("KuboFun supports Starknet Mainnet only. Switch your wallet to Mainnet.");
          setAccount(null);
          setWallet(null);
          return;
        }
        setAccount(nextAccount);
        if (nextAccount) setError("");
        if (!nextAccount) setWallet(null);
      },
    );

    return unsubscribe;
  }, [wallet]);

  const refreshWallets = useCallback(() => {
    void getBrowserStore()
      .then((discovery) => {
        setWallets(discovery.getWallets());
        discovery._refreshInjectedWallets();
      })
      .catch(() => {
        setError("Could not load wallet providers. Please try again.");
      });
  }, []);

  const connectWallet = useCallback(
    async (selectedWallet: WalletWithStarknetFeatures, silent = false) => {
      try {
        setConnecting(true);
        if (!silent) setError("");

        const result = await selectedWallet.features[
          "standard:connect"
        ].connect(silent ? { silent: true } : {});

        const connectedAccount = result.accounts[0];

        if (!connectedAccount) {
          throw new Error("The wallet did not return an account. Unlock it and try again.");
        }
        assertMainnetAccount(connectedAccount);

        setWallet(selectedWallet);
        setAccount(connectedAccount);

        if (typeof window !== "undefined") {
          const walletId = `${selectedWallet.name}::${selectedWallet.features["starknet:walletApi"].id}`;
          window.localStorage.setItem(SAVED_WALLET_KEY, walletId);
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Could not connect wallet.";
        if (!silent) setError(message);
        throw err;
      } finally {
        setConnecting(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (autoReconnectAttempted.current || wallets.length === 0) return;

    const savedWalletId = window.localStorage.getItem(SAVED_WALLET_KEY);
    if (!savedWalletId) {
      autoReconnectAttempted.current = true;
      return;
    }

    const savedWallet = wallets.find((item) => {
      const id = `${item.name}::${item.features["starknet:walletApi"].id}`;
      return id === savedWalletId;
    });

    if (!savedWallet) return;

    autoReconnectAttempted.current = true;
    // Wallet extensions can be slow to wake up, so try a few times.
    void (async () => {
      for (const delay of [0, 800, 2000, 4000]) {
        await new Promise((resolve) => setTimeout(resolve, delay));
        // Stop if the person has disconnected or picked another wallet.
        if (window.localStorage.getItem(SAVED_WALLET_KEY) !== savedWalletId) return;
        try {
          await connectWallet(savedWallet, true);
          return;
        } catch {
          // The wallet may be locked or not ready yet.
        }
      }
    })();
  }, [wallets, connectWallet]);

  const disconnectWallet = useCallback(async () => {
    window.localStorage.removeItem(SAVED_WALLET_KEY);

    if (wallet) {
      await wallet.features["standard:disconnect"].disconnect();
    }
    setWallet(null);
    setAccount(null);
    setError("");
  }, [wallet]);

  const value: WalletContextValue = {
    wallets,
    wallet,
    account,
    connecting,
    error,
    connectWallet,
    disconnectWallet,
    refreshWallets,
    clearError: () => setError(""),
  };

  return (
    <WalletContext.Provider value={value}>
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet() {
  const context = useContext(WalletContext);
  if (!context) {
    throw new Error("useWallet must be used inside WalletProvider.");
  }
  return context;
}
