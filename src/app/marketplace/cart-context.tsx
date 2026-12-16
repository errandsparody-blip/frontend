"use client";

/**
 * Global marketplace cart — spans multiple stores, grouped by vendor.
 * Persisted in localStorage. Distinct from the per-store cart used on an
 * individual storefront.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export type ShopCountry = "US" | "CA";

export interface MpCartItem {
  productId: string;
  vendorSlug: string;
  storeName: string;
  name: string;
  unitRetailCents: number;
  imageUrl: string | null;
  available: number;
  quantity: number;
  /** Warehouse country this product is stored in. A cart may hold only ONE
   *  country's items (US-stored and CA-stored goods ship from different
   *  warehouses and can't share a cart). Older cookies without this default US. */
  country: ShopCountry;
}

/** Result of attempting to add an item to the cart. */
export type AddResult = "added" | "country_mismatch";

export interface MpCartGroup {
  vendorSlug: string;
  storeName: string;
  items: MpCartItem[];
  subtotalCents: number;
}

interface MpCartState {
  items: MpCartItem[];
  groups: MpCartGroup[];
  /** Adds an item. Refuses with "country_mismatch" (cart unchanged) if the
   *  item's warehouse country differs from the items already in the cart. */
  add: (item: Omit<MpCartItem, "quantity">, qty?: number) => AddResult;
  setQty: (productId: string, qty: number) => void;
  remove: (productId: string) => void;
  clear: () => void;
  count: number;
  subtotalCents: number;
  /** The country of the items currently in the cart, or null when empty. */
  cartCountry: ShopCountry | null;
  /** Which country's inventory the shopper is browsing (persisted). */
  shopCountry: ShopCountry;
  setShopCountry: (c: ShopCountry) => void;
  /** True once the cart has loaded from the cookie. Consumers that clear the
   *  cart on mount (e.g. the order-confirmation page) must wait for this, or the
   *  hydration effect races them and restores the just-cleared item. */
  hydrated: boolean;
}

// The cart is stored in a COOKIE scoped to the registrable domain
// (`.myusaerrands.com`) — not localStorage — so it's the SAME cart on the apex
// (myusaerrands.com) and on every vendor subdomain (<slug>.myusaerrands.com).
// localStorage can't be shared across those origins; a parent-domain cookie can.
// On localhost / Vercel previews there's no shared parent, so it falls back to a
// host-only cookie (still one cart per origin, same as before).
const COOKIE_KEY = "ue_mp_cart";
const LEGACY_LS_KEY = "ue_marketplace_cart"; // migrate old localStorage carts once
const COOKIE_MAX_BYTES = 3800; // stay under the ~4KB per-cookie limit

function rootDomain(): string {
  return process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "myusaerrands.com";
}

/** Cookie Domain that spans apex + all subdomains, or undefined off-platform. */
function cartCookieDomain(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const host = window.location.hostname;
  const root = rootDomain();
  if (host === root || host.endsWith(`.${root}`)) return `.${root}`;
  return undefined; // localhost / *.vercel.app → host-only cookie
}

function readCartCookie(): MpCartItem[] {
  if (typeof document === "undefined") return [];
  const m = document.cookie.match(new RegExp(`(?:^|; )${COOKIE_KEY}=([^;]*)`));
  if (!m) return [];
  try {
    const parsed = JSON.parse(decodeURIComponent(m[1]!));
    return Array.isArray(parsed) ? (parsed as MpCartItem[]) : [];
  } catch {
    return [];
  }
}

function writeCartCookie(items: MpCartItem[]): void {
  if (typeof document === "undefined") return;
  const domain = cartCookieDomain();
  const secure = window.location.protocol === "https:";
  const base = (payload: string, maxAge: number) => {
    const parts = [`${COOKIE_KEY}=${payload}`, "path=/", `max-age=${maxAge}`, "samesite=lax"];
    if (domain) parts.push(`domain=${domain}`);
    if (secure) parts.push("secure");
    return parts.join("; ");
  };
  // Serialise; if it's too big for a cookie, drop the heaviest field (imageUrl)
  // so the cart still travels across origins (thumbnails degrade gracefully).
  let payload = encodeURIComponent(JSON.stringify(items));
  if (payload.length > COOKIE_MAX_BYTES) {
    const slim = items.map(({ imageUrl: _drop, ...rest }) => ({ ...rest, imageUrl: null }));
    payload = encodeURIComponent(JSON.stringify(slim));
  }
  document.cookie = base(payload, items.length === 0 ? 0 : 60 * 60 * 24 * 30);
}

const Ctx = createContext<MpCartState | null>(null);

const SHOP_COUNTRY_KEY = "ue_mp_shop_country";

export function MarketplaceCartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<MpCartItem[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [shopCountry, setShopCountryState] = useState<ShopCountry>("US");
  // Synchronous mirror of `items` so `add` can check the cart's country without
  // depending on (and so capturing a stale) items array.
  const itemsRef = useRef<MpCartItem[]>([]);
  itemsRef.current = items;

  useEffect(() => {
    try {
      const saved = localStorage.getItem(SHOP_COUNTRY_KEY);
      if (saved === "CA" || saved === "US") setShopCountryState(saved);
    } catch {
      /* ignore */
    }
  }, []);

  const setShopCountry = useCallback((c: ShopCountry) => {
    setShopCountryState(c);
    try {
      localStorage.setItem(SHOP_COUNTRY_KEY, c);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    let initial = readCartCookie();
    // One-time migration: seed from a legacy per-origin localStorage cart.
    if (initial.length === 0) {
      try {
        const raw = localStorage.getItem(LEGACY_LS_KEY);
        if (raw) {
          const legacy = JSON.parse(raw) as MpCartItem[];
          if (Array.isArray(legacy) && legacy.length > 0) {
            initial = legacy;
            writeCartCookie(legacy);
          }
          localStorage.removeItem(LEGACY_LS_KEY);
        }
      } catch {
        /* ignore */
      }
    }
    // Backfill country on legacy cookies written before the US/CA split.
    setItems(initial.map((i) => ({ ...i, country: i.country === "CA" ? "CA" : "US" })));
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    writeCartCookie(items);
  }, [items, hydrated]);

  const add = useCallback((item: Omit<MpCartItem, "quantity">, qty = 1): AddResult => {
    // No-mix rule: a cart can hold only one warehouse country's items. Refuse an
    // item from the other country (the caller prompts the shopper to clear the
    // cart first). Read the current items synchronously to decide before setState.
    const current = itemsRef.current;
    const existingCountry = current[0]?.country;
    if (existingCountry && existingCountry !== item.country) {
      return "country_mismatch";
    }
    setItems((prev) => {
      const existing = prev.find((i) => i.productId === item.productId);
      if (existing) {
        return prev.map((i) =>
          i.productId === item.productId
            ? { ...i, quantity: Math.min(item.available, i.quantity + qty) }
            : i,
        );
      }
      return [...prev, { ...item, quantity: Math.min(item.available, qty) }];
    });
    return "added";
  }, []);

  const setQty = useCallback((productId: string, qty: number) => {
    setItems((prev) =>
      prev
        .map((i) =>
          i.productId === productId
            ? { ...i, quantity: Math.max(0, Math.min(i.available, qty)) }
            : i,
        )
        .filter((i) => i.quantity > 0),
    );
  }, []);

  const remove = useCallback(
    (productId: string) => setItems((prev) => prev.filter((i) => i.productId !== productId)),
    [],
  );
  const clear = useCallback(() => {
    setItems([]);
    // Persist the empty cart immediately (don't wait for the effect) so a
    // subsequent read of the cookie — including this provider's own hydration —
    // can't restore the just-cleared items.
    writeCartCookie([]);
  }, []);

  const value = useMemo<MpCartState>(() => {
    const byVendor = new Map<string, MpCartGroup>();
    for (const i of items) {
      const g = byVendor.get(i.vendorSlug) ?? {
        vendorSlug: i.vendorSlug,
        storeName: i.storeName,
        items: [],
        subtotalCents: 0,
      };
      g.items.push(i);
      g.subtotalCents += i.unitRetailCents * i.quantity;
      byVendor.set(i.vendorSlug, g);
    }
    return {
      items,
      groups: [...byVendor.values()],
      add,
      setQty,
      remove,
      clear,
      count: items.reduce((s, i) => s + i.quantity, 0),
      subtotalCents: items.reduce((s, i) => s + i.unitRetailCents * i.quantity, 0),
      cartCountry: items[0]?.country ?? null,
      shopCountry,
      setShopCountry,
      hydrated,
    };
  }, [items, add, setQty, remove, clear, shopCountry, setShopCountry, hydrated]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useMarketplaceCart(): MpCartState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useMarketplaceCart must be used within MarketplaceCartProvider");
  return ctx;
}
