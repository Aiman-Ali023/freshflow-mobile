import { useEffect, useState } from "react";
import {
  Alert,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { supabase } from "../lib/supabase";

type Role = "customer" | "driver";
type Tier = "Tier 1" | "Tier 2" | "Tier 3";

interface Product {
  id: string;
  name: string;
  unit: string;
  category: string;
  prices: Record<Tier, number>;
  stock: number;
}

interface PriceTierRow {
  id: string;
  product_id: string;
  min_qty: number;
  tier_price: number;
}

interface Order {
  id: string;
  itemsSummary: string;
  total: number;
  status: "Pending Verification" | "Verified (Locked)" | "Delivered";
  createdAt: string;
}

interface DeliveryStop {
  id: string;
  storeName: string;
  address: string;
  orderId: string;
  amountDue: number;
  status: "Assigned" | "Delivered";
  podUploaded: boolean;
  paymentLogged: string;
  clientPaymentId?: string;
}

const CATALOG: Product[] = [
  {
    id: "P-101",
    name: "Super Kernel Basmati Rice",
    unit: "50 kg Sack",
    category: "Grains",
    prices: { "Tier 1": 11500, "Tier 2": 12000, "Tier 3": 12500 },
    stock: 140,
  },
  {
    id: "P-102",
    name: "Cooking Oil Carton (1L x 12)",
    unit: "12L Carton",
    category: "Oils & Ghee",
    prices: { "Tier 1": 5400, "Tier 2": 5650, "Tier 3": 5900 },
    stock: 220,
  },
  {
    id: "P-103",
    name: "White Refined Sugar",
    unit: "50 kg Bag",
    category: "Essentials",
    prices: { "Tier 1": 6800, "Tier 2": 7050, "Tier 3": 7300 },
    stock: 95,
  },
  {
    id: "P-104",
    name: "Frozen Chicken Breast Bulk",
    unit: "20 kg Box",
    category: "Meat & Poultry",
    prices: { "Tier 1": 14200, "Tier 2": 14800, "Tier 3": 15400 },
    stock: 60,
  },
  {
    id: "P-105",
    name: "Carbonated Cola Pack (1.5L x 6)",
    unit: "6-Bottle Crate",
    category: "Beverages",
    prices: { "Tier 1": 980, "Tier 2": 1040, "Tier 3": 1100 },
    stock: 310,
  },
];

function createUuid(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function mapLiveProducts(rows: any[], tiers: PriceTierRow[]): Product[] {
  return rows.map((row, index) => {
    const base = Number(row.base_price ?? 1000);
    const rowTiers = tiers
      .filter((t) => t.product_id === row.id)
      .sort((a, b) => Number(a.min_qty) - Number(b.min_qty));

    const tier1 = rowTiers[0] ? Number(rowTiers[0].tier_price) : base;
    const tier2 = rowTiers[1]
      ? Number(rowTiers[1].tier_price)
      : Math.round(base * 1.04);
    const tier3 = rowTiers[2]
      ? Number(rowTiers[2].tier_price)
      : Math.round(base * 1.08);

    return {
      id: String(row.id ?? `LIVE-${index + 1}`),
      name: String(row.name ?? `Wholesale Item #${index + 1}`),
      unit: String(row.unit ?? "Carton"),
      category: String(row.sku ?? "Wholesale"),
      prices: {
        "Tier 1": tier1,
        "Tier 2": tier2,
        "Tier 3": tier3,
      },
      stock: Number(row.stock_qty ?? 100),
    };
  });
}

async function handleSupabaseSignIn(email: string, password: string) {
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error) {
      return { user: null, errorMessage: error.message };
    }

    return { user: data.user, errorMessage: null };
  } catch (err: any) {
    return {
      user: null,
      errorMessage: err?.message ?? "Unable to reach authentication service.",
    };
  }
}

async function loadWholesaleCatalog() {
  try {
    const { data: products, error: pErr } = await supabase
      .from("products")
      .select("id, sku, name, unit, base_price, stock_qty")
      .order("name", { ascending: true });

    const { data: tiers, error: tErr } = await supabase
      .from("product_price_tiers")
      .select("id, product_id, min_qty, tier_price")
      .order("min_qty", { ascending: true });

    if (pErr || tErr) {
      console.warn("Catalog query notice:", (pErr || tErr)?.message);
      return {
        products: [] as Product[],
        tiers: [] as PriceTierRow[],
        isLive: false,
      };
    }

    const tierRows = (tiers ?? []) as PriceTierRow[];
    const mapped =
      products && products.length > 0
        ? mapLiveProducts(products, tierRows)
        : [];

    return {
      products: mapped,
      tiers: tierRows,
      isLive: mapped.length > 0,
    };
  } catch (err) {
    console.warn("Catalog fetch fallback:", err);
    return {
      products: [] as Product[],
      tiers: [] as PriceTierRow[],
      isLive: false,
    };
  }
}

export default function WholesaleApp() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [authMode, setAuthMode] = useState<"Supabase Live" | "Demo Preview">(
    "Demo Preview",
  );
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [role, setRole] = useState<Role>("customer");
  const [email, setEmail] = useState("store@freshmart.pk");
  const [password, setPassword] = useState("123456");

  const [liveProducts, setLiveProducts] = useState<Product[]>([]);
  const [isCatalogLive, setIsCatalogLive] = useState(false);

  const [tier, setTier] = useState<Tier>("Tier 1");
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({
    "P-101": 2,
    "P-102": 3,
  });
  const [orders, setOrders] = useState<Order[]>([
    {
      id: "ORD-2041",
      itemsSummary: "3x Basmati Rice (50kg), 5x Cooking Oil Carton",
      total: 61500,
      status: "Verified (Locked)",
      createdAt: "Today, 10:15 AM",
    },
  ]);

  const [stops, setStops] = useState<DeliveryStop[]>([
    {
      id: "STOP-1",
      storeName: "FreshMart Supermarket (Johar Town)",
      address: "Block G-1, Main Boulevard, Lahore",
      orderId: "ORD-2041",
      amountDue: 61500,
      status: "Assigned",
      podUploaded: false,
      paymentLogged: "Not Collected",
    },
    {
      id: "STOP-2",
      storeName: "Al-Madina Cash & Carry (Model Town)",
      address: "Link Road, Model Town, Lahore",
      orderId: "ORD-2039",
      amountDue: 42800,
      status: "Assigned",
      podUploaded: false,
      paymentLogged: "Not Collected",
    },
  ]);

  const activeCatalog =
    isCatalogLive && liveProducts.length > 0 ? liveProducts : CATALOG;

  useEffect(() => {
    if (!isLoggedIn || authMode !== "Supabase Live") return;

    loadWholesaleCatalog().then(({ products, tiers, isLive }) => {
      console.log("Loaded products:", products);
      console.log("Loaded tiers:", tiers);
      if (isLive && products.length > 0) {
        setLiveProducts(products);
        setIsCatalogLive(true);
      } else {
        setIsCatalogLive(false);
      }
    });
  }, [isLoggedIn, authMode]);

  const handleLogin = async () => {
    if (!email.trim() || !password.trim()) {
      Alert.alert("Missing Info", "Please enter email and password.");
      return;
    }

    setIsSigningIn(true);
    const { user, errorMessage } = await handleSupabaseSignIn(email, password);
    setIsSigningIn(false);

    if (user) {
      setAuthMode("Supabase Live");
      setIsLoggedIn(true);
      return;
    }

    setAuthMode("Demo Preview");
    setIsCatalogLive(false);
    setIsLoggedIn(true);
    if (errorMessage) {
      console.log("Demo preview fallback active:", errorMessage);
    }
  };

  const enterDemoDirectly = () => {
    setAuthMode("Demo Preview");
    setIsCatalogLive(false);
    setIsLoggedIn(true);
  };

  const updateQty = (productId: string, delta: number) => {
    setCart((prev) => {
      const next = (prev[productId] || 0) + delta;
      if (next <= 0) {
        const copy = { ...prev };
        delete copy[productId];
        return copy;
      }
      return { ...prev, [productId]: next };
    });
  };

  const cartEntries = Object.entries(cart);
  const cartTotal = cartEntries.reduce((sum, [id, qty]) => {
    const product = activeCatalog.find((p) => p.id === id);
    return sum + (product ? product.prices[tier] * qty : 0);
  }, 0);

  const placeBulkOrder = async () => {
    if (cartEntries.length === 0) {
      Alert.alert("Empty Cart", "Add bulk items before placing an order.");
      return;
    }
    const summary = cartEntries
      .map(([id, qty]) => {
        const p = activeCatalog.find((item) => item.id === id);
        return `${qty}x ${p?.name ?? id}`;
      })
      .join(", ");

    const newOrder: Order = {
      id: `ORD-${Math.floor(2042 + Math.random() * 50)}`,
      itemsSummary: summary,
      total: cartTotal,
      status: "Pending Verification",
      createdAt: "Just now",
    };

    if (authMode === "Supabase Live" && isCatalogLive) {
      try {
        const { data: userData } = await supabase.auth.getUser();
        if (userData?.user) {
          await supabase.from("orders").insert({
            created_by: userData.user.id,
            status: "pending",
            total_amount: cartTotal,
          });
        }
      } catch (err) {
        console.warn("Order sync skipped in demo:", err);
      }
    }

    setOrders([newOrder, ...orders]);
    setCart({});
    Alert.alert(
      "Bulk Order Submitted",
      `Order ${newOrder.id} (Rs. ${newOrder.total.toLocaleString()}) sent to warehouse!`,
    );
  };

  const cancelOrder = (orderId: string) => {
    setOrders((prev) => prev.filter((o) => o.id !== orderId));
  };

  const capturePod = (stopId: string) => {
    setStops((prev) =>
      prev.map((s) => (s.id === stopId ? { ...s, podUploaded: true } : s)),
    );
  };

  const logPayment = async (stopId: string, method: string) => {
    const paymentUuid = createUuid();
    setStops((prev) =>
      prev.map((s) =>
        s.id === stopId
          ? { ...s, paymentLogged: method, clientPaymentId: paymentUuid }
          : s,
      ),
    );
  };

  const completeDelivery = async (stop: DeliveryStop) => {
    if (!stop.podUploaded) {
      Alert.alert(
        "POD Required",
        "Please capture Proof-of-Delivery photo before completing this stop.",
      );
      return;
    }

    if (
      authMode === "Supabase Live" &&
      stop.paymentLogged !== "Not Collected"
    ) {
      try {
        const methodCode =
          stop.paymentLogged === "Cash Collected" ? "cash" : "cheque";
        await supabase.rpc("sync_driver_payments", {
          p_payments: [
            {
              client_payment_id: stop.clientPaymentId ?? createUuid(),
              amount: stop.amountDue,
              payment_method: methodCode,
              notes: `${stop.storeName} (${stop.orderId})`,
            },
          ],
        });
      } catch (err) {
        console.warn("Payment RPC skipped in demo:", err);
      }
    }

    setStops((prev) =>
      prev.map((s) => (s.id === stop.id ? { ...s, status: "Delivered" } : s)),
    );
  };

  if (!isLoggedIn) {
    return (
      <SafeAreaView style={styles.loginContainer}>
        <View style={styles.loginCard}>
          <Text style={styles.badge}>B2B WHOLESALE PORTAL</Text>
          <Text style={styles.title}>Universal Food Wholesale</Text>
          <Text style={styles.subtitle}>
            Sign in to manage bulk orders or daily deliveries
          </Text>

          <View style={styles.roleRow}>
            <TouchableOpacity
              style={[
                styles.roleBtn,
                role === "customer" && styles.roleBtnActive,
              ]}
              onPress={() => {
                setRole("customer");
                setEmail("store@freshmart.pk");
              }}
            >
              <Text
                style={[
                  styles.roleText,
                  role === "customer" && styles.roleTextActive,
                ]}
              >
                Store Owner
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.roleBtn,
                role === "driver" && styles.roleBtnActive,
              ]}
              onPress={() => {
                setRole("driver");
                setEmail("driver1@freshflow.pk");
              }}
            >
              <Text
                style={[
                  styles.roleText,
                  role === "driver" && styles.roleTextActive,
                ]}
              >
                Delivery Driver
              </Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.label}>Business Email</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            placeholder="Enter email"
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
          />

          <Text style={styles.label}>Password</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder="Enter password"
            placeholderTextColor="#94A3B8"
            secureTextEntry
          />

          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={handleLogin}
            disabled={isSigningIn}
          >
            <Text style={styles.primaryBtnText}>
              {isSigningIn
                ? "Signing In..."
                : `Sign In as ${role === "customer" ? "Store Owner" : "Driver"}`}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.demoLinkBtn}
            onPress={enterDemoDirectly}
          >
            <Text style={styles.demoLinkText}>
              Quick Demo Mode (Clean Preview)
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (role === "customer") {
    const filteredProducts = activeCatalog.filter((p) =>
      p.name.toLowerCase().includes(search.toLowerCase()),
    );

    return (
      <SafeAreaView style={styles.appContainer}>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.topBar}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.headerTitle}>FreshMart Supermarket</Text>
              <Text style={styles.headerSub}>
                {authMode} •{" "}
                {isCatalogLive ? "Live Supabase Catalog" : "Prototype Catalog"}{" "}
                • Credit: Rs. 185,000
              </Text>
            </View>
            <TouchableOpacity
              style={styles.logoutBtn}
              onPress={() => setIsLoggedIn(false)}
            >
              <Text style={styles.logoutText}>Switch Role</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>
              Wholesale Price Tier (WS-01)
            </Text>
            <View style={styles.tierRow}>
              {(["Tier 1", "Tier 2", "Tier 3"] as Tier[]).map((t) => (
                <TouchableOpacity
                  key={t}
                  style={[styles.tierPill, tier === t && styles.tierPillActive]}
                  onPress={() => setTier(t)}
                >
                  <Text
                    style={[
                      styles.tierPillText,
                      tier === t && styles.tierPillTextActive,
                    ]}
                  >
                    {t}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>
              Wholesale Catalog ({tier} Pricing)
            </Text>
            <TextInput
              style={styles.searchInput}
              placeholder="Search rice, oil, sugar, chicken..."
              placeholderTextColor="#94A3B8"
              value={search}
              onChangeText={setSearch}
            />

            {filteredProducts.map((item) => {
              const qty = cart[item.id] || 0;
              return (
                <View key={item.id} style={styles.productRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.productName}>{item.name}</Text>
                    <Text style={styles.productMeta}>
                      {item.unit} • In Stock: {item.stock}
                    </Text>
                    <Text style={styles.productPrice}>
                      Rs. {item.prices[tier].toLocaleString()} / unit
                    </Text>
                  </View>

                  <View style={styles.qtyBox}>
                    <TouchableOpacity
                      style={styles.qtyBtn}
                      onPress={() => updateQty(item.id, -1)}
                    >
                      <Text style={styles.qtyBtnText}>-</Text>
                    </TouchableOpacity>
                    <Text style={styles.qtyValue}>{qty}</Text>
                    <TouchableOpacity
                      style={styles.qtyBtn}
                      onPress={() => updateQty(item.id, 1)}
                    >
                      <Text style={styles.qtyBtnText}>+</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>

          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Bulk Cart & Checkout (S2-1)</Text>
            {cartEntries.length === 0 ? (
              <Text style={styles.emptyText}>No bulk items in cart yet.</Text>
            ) : (
              <>
                {cartEntries.map(([id, qty]) => {
                  const p = activeCatalog.find((prod) => prod.id === id);
                  if (!p) return null;
                  return (
                    <View key={id} style={styles.cartLine}>
                      <Text style={styles.cartItemText}>
                        {qty}x {p.name}
                      </Text>
                      <Text style={styles.cartItemPrice}>
                        Rs. {(p.prices[tier] * qty).toLocaleString()}
                      </Text>
                    </View>
                  );
                })}
                <View style={styles.totalRow}>
                  <Text style={styles.totalLabel}>Total Wholesale Bill</Text>
                  <Text style={styles.totalValue}>
                    Rs. {cartTotal.toLocaleString()}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={placeBulkOrder}
                >
                  <Text style={styles.primaryBtnText}>Submit Bulk Order</Text>
                </TouchableOpacity>
              </>
            )}
          </View>

          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Recent Orders & Status</Text>
            {orders.map((order) => (
              <View key={order.id} style={styles.orderCard}>
                <View style={styles.orderHeader}>
                  <Text style={styles.orderId}>{order.id}</Text>
                  <Text
                    style={[
                      styles.statusBadge,
                      order.status === "Pending Verification"
                        ? styles.statusPending
                        : styles.statusVerified,
                    ]}
                  >
                    {order.status}
                  </Text>
                </View>
                <Text style={styles.orderSummary}>{order.itemsSummary}</Text>
                <Text style={styles.orderFooter}>
                  Total: Rs. {order.total.toLocaleString()} • {order.createdAt}
                </Text>
                {order.status === "Pending Verification" && (
                  <TouchableOpacity
                    style={styles.cancelOrderBtn}
                    onPress={() => cancelOrder(order.id)}
                  >
                    <Text style={styles.cancelOrderText}>
                      Amend / Cancel Before Picking
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ))}
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.appContainer}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.topBar}>
          <View style={{ flex: 1, paddingRight: 8 }}>
            <Text style={styles.headerTitle}>Driver Route — Van #04</Text>
            <Text style={styles.headerSub}>
              {authMode} • Assigned Store Stops • Offline Sync Ready
            </Text>
          </View>
          <TouchableOpacity
            style={styles.logoutBtn}
            onPress={() => setIsLoggedIn(false)}
          >
            <Text style={styles.logoutText}>Switch Role</Text>
          </TouchableOpacity>
        </View>

        {stops.map((stop, index) => (
          <View key={stop.id} style={styles.sectionCard}>
            <View style={styles.orderHeader}>
              <Text style={styles.sectionTitle}>
                Stop #{index + 1}: {stop.storeName}
              </Text>
              <Text
                style={[
                  styles.statusBadge,
                  stop.status === "Delivered"
                    ? styles.statusVerified
                    : styles.statusPending,
                ]}
              >
                {stop.status}
              </Text>
            </View>
            <Text style={styles.productMeta}>{stop.address}</Text>
            <Text style={styles.productPrice}>
              Order {stop.orderId} • Collect: Rs.{" "}
              {stop.amountDue.toLocaleString()}
            </Text>

            <View style={styles.driverMetaBox}>
              <Text style={styles.driverMetaText}>
                POD Photo:{" "}
                {stop.podUploaded ? "Captured (POD_IMG.jpg)" : "Pending"}
              </Text>
              <Text style={styles.driverMetaText}>
                Payment: {stop.paymentLogged}
              </Text>
            </View>

            {stop.status !== "Delivered" && (
              <>
                <View style={styles.actionRow}>
                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() => capturePod(stop.id)}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {stop.podUploaded
                        ? "POD Photo Saved"
                        : "Capture POD Photo"}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() => logPayment(stop.id, "Cash Collected")}
                  >
                    <Text style={styles.secondaryBtnText}>Log Cash</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() => logPayment(stop.id, "Cheque Collected")}
                  >
                    <Text style={styles.secondaryBtnText}>Log Cheque</Text>
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={() => completeDelivery(stop)}
                >
                  <Text style={styles.primaryBtnText}>
                    Mark Delivery Completed
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  loginContainer: {
    flex: 1,
    backgroundColor: "#0F172A",
    justifyContent: "center",
    alignItems: "center",
    paddingTop: 64,
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  loginCard: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 26,
    borderTopWidth: 5,
    borderTopColor: "#D97706",
    shadowColor: "#000000",
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 8,
  },
  badge: {
    alignSelf: "flex-start",
    backgroundColor: "#FEF3C7",
    color: "#92400E",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    marginBottom: 12,
  },
  title: { fontSize: 24, fontWeight: "800", color: "#0F172A" },
  subtitle: { fontSize: 14, color: "#64748B", marginTop: 4, marginBottom: 20 },
  roleRow: {
    flexDirection: "row",
    backgroundColor: "#F1F5F9",
    borderRadius: 12,
    padding: 4,
    marginBottom: 18,
  },
  roleBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 9,
    alignItems: "center",
  },
  roleBtnActive: { backgroundColor: "#1E293B" },
  roleText: { fontSize: 14, fontWeight: "600", color: "#475569" },
  roleTextActive: { color: "#FBBF24" },
  label: { fontSize: 13, fontWeight: "600", color: "#1E293B", marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: "#0F172A",
    marginBottom: 14,
    backgroundColor: "#F8FAFC",
  },
  primaryBtn: {
    backgroundColor: "#D97706",
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: "center",
    marginTop: 8,
  },
  primaryBtnText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  demoLinkBtn: {
    marginTop: 12,
    paddingVertical: 6,
    alignItems: "center",
  },
  demoLinkText: {
    color: "#475569",
    fontSize: 12,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
  appContainer: { flex: 1, backgroundColor: "#F1F5F9" },
  scrollContent: {
    paddingTop: 72,
    paddingHorizontal: 16,
    paddingBottom: 32,
    maxWidth: 720,
    width: "100%",
    alignSelf: "center",
  },
  topBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#0F172A",
    borderBottomWidth: 3,
    borderBottomColor: "#D97706",
    padding: 18,
    borderRadius: 16,
    marginBottom: 14,
  },
  headerTitle: { color: "#FFFFFF", fontSize: 18, fontWeight: "800" },
  headerSub: { color: "#FDE68A", fontSize: 12, marginTop: 3 },
  logoutBtn: {
    backgroundColor: "#1E293B",
    borderWidth: 1,
    borderColor: "#D97706",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  logoutText: { color: "#FBBF24", fontSize: 12, fontWeight: "700" },
  sectionCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#0F172A",
    marginBottom: 10,
  },
  tierRow: { flexDirection: "row", gap: 8 },
  tierPill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 9,
    backgroundColor: "#F1F5F9",
    alignItems: "center",
  },
  tierPillActive: { backgroundColor: "#0F172A" },
  tierPillText: { fontWeight: "600", color: "#475569" },
  tierPillTextActive: { color: "#FBBF24", fontWeight: "700" },
  searchInput: {
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: "#0F172A",
    marginBottom: 12,
    backgroundColor: "#F8FAFC",
  },
  productRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
  },
  productName: { fontSize: 15, fontWeight: "700", color: "#0F172A" },
  productMeta: { fontSize: 12, color: "#64748B", marginTop: 2 },
  productPrice: {
    fontSize: 14,
    fontWeight: "700",
    color: "#B45309",
    marginTop: 4,
  },
  qtyBox: { flexDirection: "row", alignItems: "center", gap: 10 },
  qtyBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: "#0F172A",
    alignItems: "center",
    justifyContent: "center",
  },
  qtyBtnText: { fontSize: 18, fontWeight: "700", color: "#FBBF24" },
  qtyValue: {
    fontSize: 15,
    fontWeight: "700",
    color: "#0F172A",
    minWidth: 20,
    textAlign: "center",
  },
  emptyText: { color: "#64748B", fontSize: 14 },
  cartLine: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 6,
  },
  cartItemText: { fontSize: 14, color: "#334155" },
  cartItemPrice: { fontSize: 14, fontWeight: "600", color: "#0F172A" },
  totalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: "#E2E8F0",
    paddingTop: 10,
    marginTop: 8,
  },
  totalLabel: { fontSize: 15, fontWeight: "700", color: "#0F172A" },
  totalValue: { fontSize: 17, fontWeight: "800", color: "#B45309" },
  orderCard: {
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
  },
  orderHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  orderId: { fontSize: 15, fontWeight: "800", color: "#0F172A" },
  statusBadge: {
    fontSize: 11,
    fontWeight: "700",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statusPending: { backgroundColor: "#FEF3C7", color: "#B45309" },
  statusVerified: { backgroundColor: "#DBEAFE", color: "#1E3A8A" },
  orderSummary: { fontSize: 13, color: "#334155", marginBottom: 4 },
  orderFooter: { fontSize: 12, color: "#64748B" },
  cancelOrderBtn: {
    marginTop: 8,
    alignSelf: "flex-start",
    backgroundColor: "#FEE2E2",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  cancelOrderText: { color: "#B91C1C", fontSize: 12, fontWeight: "700" },
  driverMetaBox: {
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    padding: 10,
    borderRadius: 10,
    marginTop: 10,
  },
  driverMetaText: { fontSize: 13, fontWeight: "600", color: "#1E293B" },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
  secondaryBtn: {
    backgroundColor: "#EFF6FF",
    borderWidth: 1,
    borderColor: "#BFDBFE",
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
  },
  secondaryBtnText: { fontSize: 12, fontWeight: "700", color: "#1E3A8A" },
});
