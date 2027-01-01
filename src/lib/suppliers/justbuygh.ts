import { SupplierProvider, StandardProduct, OrderResponse } from "./types";

export type JustBuyMtnTier = "mtn" | "mtn_express";

export class JustBuyGHProvider implements SupplierProvider {
  name = "JustBuyGH";
  private apiKey: string;
  private baseUrl: string;
  private mtnTier: JustBuyMtnTier;

  constructor(apiKey: string, baseUrl?: string, mtnTier: JustBuyMtnTier = "mtn") {
    this.apiKey = apiKey.trim();
    const resolved = (baseUrl || "https://api.dataplug.store/functions/v1").trim();
    this.baseUrl = resolved.endsWith("/") ? resolved.slice(0, -1) : resolved;
    this.mtnTier = mtnTier === "mtn_express" ? "mtn_express" : "mtn";
  }

  private async request(endpoint: string, options: RequestInit = {}, timeoutMs = 15000) {
    const url = `${this.baseUrl}${endpoint}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...options,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          ...options.headers,
        },
        signal: controller.signal,
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const message =
          data.message ||
          data.error ||
          `JustBuyGH API error: ${response.status}`;
        const err = new Error(message) as any;
        err.status = response.status;
        err.data = data;
        throw err;
      }

      return data;
    } catch (err: any) {
      if (err.name === "AbortError") {
        throw new Error("JustBuyGH API request timed out");
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Encodes a JustBuyGH package into a deterministic supplierProductId string.
   * Examples:
   *  - mtn|1
   *  - telecel|10
   *  - airteltigo|5
   *  - telecel_special|1|1GB + 200MINS
   */
  static encodeProductId(network: string, sizeGb: number | string, sizeGbText?: string | null): string {
    const net = network.trim().toLowerCase();
    const size = String(sizeGb).trim();
    if (sizeGbText && sizeGbText.trim()) {
      return `${net}|${size}|${sizeGbText.trim()}`;
    }
    return `${net}|${size}`;
  }

  /**
   * Parses a supplierProductId back into JustBuyGH /purchase parameters.
   * Accepts both "|" (canonical) and ":" (manual admin entry) delimiters.
   */
  static parseProductId(productId: number | string): {
    network: string;
    sizeGb?: number;
    sizeGbText?: string;
  } | null {
    const raw = String(productId || "").trim();
    if (!raw) return null;

    const delimiter = raw.includes("|") ? "|" : raw.includes(":") ? ":" : null;
    if (!delimiter) return null;

    const parts = raw.split(delimiter).map((p) => p.trim());
    const network = (parts[0] || "").toLowerCase();
    const sizePart = parts[1] || "";
    const textPart = parts.slice(2).join(delimiter).trim();

    if (!network) return null;

    const numericSize = parseFloat(sizePart.replace(/[^0-9.]/g, ""));
    const sizeGb = Number.isFinite(numericSize) && numericSize > 0 ? numericSize : undefined;

    return {
      network,
      sizeGb,
      sizeGbText: textPart || undefined,
    };
  }

  async fetchProducts(): Promise<StandardProduct[]> {
    const data = await this.request("/get-packages");
    const rawPackages: any[] = Array.isArray(data.data) ? data.data : [];

    // Keep only the standard networks mapped to jeilinks tabs:
    // selected MTN tier (mtn or mtn_express), telecel, and airteltigo.
    const allowedNetworks = new Set<string>([this.mtnTier, "telecel", "airteltigo"]);

    // Deduplicate by (normalizedNetwork, size) keeping the lowest price if duplicates exist
    const deduped = new Map<string, StandardProduct>();

    for (const pkg of rawPackages) {
      const rawNet = String(pkg.network || "").trim().toLowerCase();
      if (!allowedNetworks.has(rawNet)) continue;

      const sizeGb = Number(pkg.size_gb);
      const price = Number(pkg.price);
      if (!Number.isFinite(sizeGb) || sizeGb <= 0 || !Number.isFinite(price) || price <= 0) {
        continue;
      }

      const normalizedNetwork = this.normalizeNetwork(rawNet);
      const sizeLabel = pkg.size_gb_text ? String(pkg.size_gb_text).trim() : `${sizeGb}GB`;
      const productId = JustBuyGHProvider.encodeProductId(rawNet, sizeGb, pkg.size_gb_text);
      const key = `${normalizedNetwork.toUpperCase()}_${sizeLabel.replace(/\s+/g, "").toUpperCase()}`;

      const candidate: StandardProduct = {
        id: productId,
        name: `${normalizedNetwork} ${sizeLabel}`,
        network: normalizedNetwork,
        size: sizeLabel,
        price,
        resellerPrice: price,
      };

      const existing = deduped.get(key);
      if (!existing || candidate.price < existing.price) {
        deduped.set(key, candidate);
      }
    }

    return Array.from(deduped.values());
  }

  async placeOrder(productId: number | string, phone: string, _reference: string): Promise<OrderResponse> {
    const parsed = JustBuyGHProvider.parseProductId(productId);
    if (!parsed || (!parsed.sizeGb && !parsed.sizeGbText)) {
      return {
        success: false,
        error: `Invalid JustBuyGH product mapping "${productId}". Expected format like "mtn|1" or "telecel|10".`,
      };
    }

    // Ensure phone is in local 10-digit Ghana format (0XXXXXXXXX)
    let formattedPhone = phone.replace(/\D/g, "");
    if (formattedPhone.startsWith("233")) {
      formattedPhone = "0" + formattedPhone.substring(3);
    } else if (!formattedPhone.startsWith("0")) {
      formattedPhone = "0" + formattedPhone;
    }

    const payload: Record<string, any> = {
      network: parsed.network,
      phone: formattedPhone,
    };

    if (parsed.sizeGbText) {
      payload.size_gb_text = parsed.sizeGbText;
      if (parsed.sizeGb !== undefined) {
        payload.size_gb = parsed.sizeGb;
      }
    } else {
      payload.size_gb = parsed.sizeGb;
    }

    console.log(
      `JustBuyGH Request: POST /purchase phone=${formattedPhone} network=${payload.network} size_gb=${payload.size_gb ?? payload.size_gb_text}`
    );

    try {
      const data = await this.request(
        "/purchase",
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
        45000
      );

      if (!data.success || !data.data) {
        return {
          success: false,
          error: data.message || data.error || "JustBuyGH returned an empty or failed response",
        };
      }

      const order = data.data;
      const orderId = (order.order_id || order.reference || "").toString();
      console.log(`JustBuyGH Response: order_id=${orderId} status=${order.status}`);

      return {
        success: true,
        supplierOrderId: orderId,
        status: this.normalizeStatus(order.status || "processing"),
      };
    } catch (error: any) {
      console.error("JustBuyGH placeOrder error:", error);
      return {
        success: false,
        error: error.message || "Order placement failed",
      };
    }
  }

  async trackOrder(supplierOrderId: string): Promise<OrderResponse> {
    try {
      const data = await this.request(
        `/track-order?reference=${encodeURIComponent(supplierOrderId)}`
      );

      if (!data.success || !data.data) {
        return {
          success: false,
          error: data.message || data.error || "Order not found",
        };
      }

      const order = data.data;
      const rawStatus = String(order.status || order.order_status || "");
      const normalizedStatus = this.normalizeStatus(rawStatus);

      return {
        success: true,
        supplierOrderId: (order.order_id || order.reference || supplierOrderId).toString(),
        status: normalizedStatus,
        error:
          normalizedStatus === "failed"
            ? data.message || data.error || `Order ${rawStatus || "failed"}`
            : undefined,
      };
    } catch (error: any) {
      console.error("JustBuyGH trackOrder error:", error);
      return {
        success: false,
        error: error.message || "Order tracking failed",
      };
    }
  }

  async fetchBalance(): Promise<number> {
    try {
      const data = await this.request("/get-balance");
      return Number(data.data?.wallet_balance ?? data.data?.balance ?? 0);
    } catch (error) {
      console.error("JustBuyGH fetchBalance error:", error);
      return 0;
    }
  }

  async registerAfa(params: {
    fullName: string;
    phoneNumber: string;
    idNumber: string;
    dateOfBirth: string;
    town: string;
    occupation: string;
    region: string;
    cropProduce: string;
    callbackUrl?: string;
  }): Promise<{
    success: boolean;
    registrationId?: string;
    status?: string;
    amountPaid?: number;
    error?: string;
  }> {
    let formattedPhone = params.phoneNumber.replace(/\D/g, "");
    if (formattedPhone.startsWith("233")) {
      formattedPhone = "0" + formattedPhone.substring(3);
    } else if (!formattedPhone.startsWith("0")) {
      formattedPhone = "0" + formattedPhone;
    }

    const payload: Record<string, string> = {
      fullName: params.fullName.trim(),
      phoneNumber: formattedPhone,
      idNumber: params.idNumber.trim(),
      dateOfBirth: params.dateOfBirth.trim(),
      town: params.town.trim(),
      occupation: params.occupation.trim(),
      region: params.region.trim(),
      cropProduce: params.cropProduce.trim(),
    };

    if (params.callbackUrl) {
      payload.callbackUrl = params.callbackUrl;
    }

    console.log(`JustBuyGH AFA Request: POST /afa-api-registration phone=${formattedPhone} fullName=${payload.fullName}`);

    try {
      const data = await this.request(
        "/afa-api-registration",
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
        45000
      );

      if (!data.success || !data.data) {
        return {
          success: false,
          error: data.message || data.error || "JustBuyGH AFA registration failed",
        };
      }

      const reg = data.data;
      const registrationId = String(reg.registration_id || reg.id || "").trim();
      const status = this.normalizeStatus(String(reg.status || "processing"));

      console.log(`JustBuyGH AFA Response: registration_id=${registrationId} status=${status}`);

      return {
        success: true,
        registrationId,
        status,
        amountPaid: reg.amount_paid !== undefined ? Number(reg.amount_paid) : undefined,
      };
    } catch (error: any) {
      console.error("JustBuyGH registerAfa error:", error);
      return {
        success: false,
        error: error.message || "AFA registration request failed",
      };
    }
  }

  /**
   * Normalize JustBuyGH order statuses to the standard set used by the app & cron job:
   * "completed", "failed", "processing"
   */
  private normalizeStatus(raw: string): string {
    const s = raw.trim().toLowerCase();
    if (["delivered", "completed", "done", "success", "successful"].includes(s)) return "completed";
    if (["failed", "refunded", "cancelled", "canceled", "rejected", "declined"].includes(s)) return "failed";
    if (["processing", "placed", "waiting", "unverified", "pending", "in_progress", "in-progress", "queued", "sent"].includes(s)) {
      return "processing";
    }
    return s;
  }

  private normalizeNetwork(network: string): string {
    const n = network.trim().toLowerCase();
    if (n === "mtn" || n === "mtn_express" || n.startsWith("mtn")) return "MTN";
    if (n === "telecel" || n.startsWith("telecel") || n.includes("voda")) return "Telecel";
    if (n === "airteltigo" || n.includes("airtel") || n.includes("tigo")) return "AirtelTigo";
    return network || "OTHER";
  }
}
