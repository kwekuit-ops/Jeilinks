"use client";

import { useState } from "react";
import { saveSystemSettings } from "./actions";
import { toast } from "react-hot-toast";
import { Save, Globe, ShieldCheck, Zap, MessageCircle, Settings2, AlertTriangle, Bell, Network, Megaphone } from "lucide-react";



export function SettingsEditor({ initialSettings }: { initialSettings: Record<string, string> }) {
  const [settings, setSettings] = useState(initialSettings);
  const [isSaving, setIsSaving] = useState(false);

  const activeSupplier = settings["SUPPLIER_TYPE"] === "BROOKSDATA" ? "BROOKSDATA" : "JUSTBUYGH";

  const handleSave = async () => {
    setIsSaving(true);
    const result = await saveSystemSettings({
      ...settings,
      SUPPLIER_TYPE: activeSupplier,
    });
    if (result.success) {
      toast.success("API settings updated successfully!");
    } else {
      toast.error(result.error || "Failed to save settings");
    }
    setIsSaving(false);
  };

  return (
    <div className="space-y-8 max-w-2xl">
      <div className="glass p-8 rounded-3xl border border-border/50 shadow-sm space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-3 text-orange-500">
              <Settings2 className="h-5 w-5" />
              <h2 className="text-xl font-bold font-outfit">General Settings</h2>
          </div>
          <div className="flex items-center space-x-3 bg-orange-50 px-4 py-2 rounded-2xl border border-orange-100">
            <span className="text-sm font-semibold text-orange-700">Maintenance Mode</span>
            <button 
              onClick={() => setSettings({...settings, MAINTENANCE_MODE: settings["MAINTENANCE_MODE"] === "true" ? "false" : "true"})}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${settings["MAINTENANCE_MODE"] === "true" ? "bg-orange-500" : "bg-gray-200"}`}
            >
              <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settings["MAINTENANCE_MODE"] === "true" ? "translate-x-6" : "translate-x-1"}`} />
            </button>
          </div>
        </div>
        
        {settings["MAINTENANCE_MODE"] === "true" && (
          <div className="flex items-start space-x-3 p-4 bg-orange-50 border border-orange-100 rounded-2xl">
            <AlertTriangle className="h-5 w-5 text-orange-600 mt-0.5" />
            <p className="text-xs text-orange-700 leading-relaxed">
              <strong>Active:</strong> The site is currently in maintenance mode. Only administrators can access the full site. Regular users will see the maintenance page.
            </p>
          </div>
        )}
      </div>

      <div className="glass p-8 rounded-3xl border border-border/50 shadow-sm space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-3 text-red-500">
              <Megaphone className="h-5 w-5" />
              <h2 className="text-xl font-bold font-outfit">Global Announcement Popup</h2>
          </div>
          <div className="flex items-center space-x-3 bg-red-50 px-4 py-2 rounded-2xl border border-red-100">
            <span className="text-sm font-semibold text-red-700">Enable Popup</span>
            <button 
              onClick={() => setSettings({...settings, POPUP_ENABLED: settings["POPUP_ENABLED"] === "true" ? "false" : "true"})}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${settings["POPUP_ENABLED"] === "true" ? "bg-red-500" : "bg-gray-200"}`}
            >
              <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settings["POPUP_ENABLED"] === "true" ? "translate-x-6" : "translate-x-1"}`} />
            </button>
          </div>
        </div>
        
        {settings["POPUP_ENABLED"] === "true" && (
          <div className="space-y-4 pt-4">
            <div className="space-y-2">
              <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">Popup Title</label>
              <input 
                type="text"
                value={settings["POPUP_TITLE"] || ""}
                onChange={(e) => setSettings({...settings, POPUP_TITLE: e.target.value})}
                className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
                placeholder="e.g. Important Update!"
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">Popup Message</label>
              <textarea 
                value={settings["POPUP_MESSAGE"] || ""}
                onChange={(e) => setSettings({...settings, POPUP_MESSAGE: e.target.value})}
                className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none min-h-[100px]"
                placeholder="Enter the announcement message to display to all users..."
              />
            </div>
          </div>
        )}
      </div>

      <div className="glass p-8 rounded-3xl border border-border/50 shadow-sm space-y-6">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center space-x-3 text-primary">
            <Globe className="h-5 w-5" />
            <h2 className="text-xl font-bold font-outfit">Supplier Configuration</h2>
          </div>
          <span className="text-xs font-bold uppercase tracking-wider bg-primary/10 text-primary px-3 py-1 rounded-full">
            {activeSupplier === "JUSTBUYGH" ? "JustBuyGH" : "BrooksData"}
          </span>
        </div>

        <div className="space-y-2">
          <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">Active Supplier</label>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setSettings({ ...settings, SUPPLIER_TYPE: "JUSTBUYGH" })}
              className={`px-4 py-3 rounded-xl border text-sm font-bold transition-all ${
                activeSupplier === "JUSTBUYGH"
                  ? "bg-primary text-primary-foreground border-primary shadow-sm"
                  : "bg-background text-muted-foreground hover:border-primary/40"
              }`}
            >
              JustBuyGH (DataPlug)
            </button>
            <button
              type="button"
              onClick={() => setSettings({ ...settings, SUPPLIER_TYPE: "BROOKSDATA" })}
              className={`px-4 py-3 rounded-xl border text-sm font-bold transition-all ${
                activeSupplier === "BROOKSDATA"
                  ? "bg-primary text-primary-foreground border-primary shadow-sm"
                  : "bg-background text-muted-foreground hover:border-primary/40"
              }`}
            >
              BrooksData
            </button>
          </div>
          <p className="text-[10px] text-muted-foreground">
            Switch the active supplier for new orders. In-flight orders from the previous supplier continue tracking automatically.
          </p>
        </div>

        {activeSupplier === "JUSTBUYGH" ? (
          <div className="space-y-4 pt-2 border-t border-border/50">
            <div className="space-y-2">
              <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">JustBuyGH API Key</label>
              <input
                type="password"
                value={settings["JUSTBUYGH_API_KEY"] || ""}
                onChange={(e) => setSettings({ ...settings, JUSTBUYGH_API_KEY: e.target.value })}
                className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
                placeholder="pk_live_..."
              />
              <p className="text-[10px] text-muted-foreground">Your secret Bearer API key from the JustBuyGH dashboard.</p>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">JustBuyGH API Base URL</label>
              <input
                type="text"
                value={settings["JUSTBUYGH_API_BASE"] || ""}
                onChange={(e) => setSettings({ ...settings, JUSTBUYGH_API_BASE: e.target.value })}
                className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
                placeholder="https://api.dataplug.store/functions/v1"
              />
              <p className="text-[10px] text-muted-foreground">Leave blank to use default: https://api.dataplug.store/functions/v1</p>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">MTN Package Tier</label>
              <select
                value={settings["JUSTBUYGH_MTN_TIER"] || "mtn"}
                onChange={(e) => setSettings({ ...settings, JUSTBUYGH_MTN_TIER: e.target.value })}
                className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
              >
                <option value="mtn">Standard MTN (mtn)</option>
                <option value="mtn_express">MTN Express (mtn_express)</option>
              </select>
              <p className="text-[10px] text-muted-foreground">Choose which JustBuyGH MTN tier maps to your MTN bundles.</p>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">JustBuyGH Webhook Signing Secret (Optional)</label>
              <input
                type="password"
                value={settings["JUSTBUYGH_WEBHOOK_SECRET"] || ""}
                onChange={(e) => setSettings({ ...settings, JUSTBUYGH_WEBHOOK_SECRET: e.target.value })}
                className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
                placeholder="whsec_..."
              />
              <p className="text-[10px] text-muted-foreground">Used to verify X-Webhook-Signature on /api/supplier-webhook.</p>
            </div>
          </div>
        ) : (
          <div className="space-y-4 pt-2 border-t border-border/50">
            <div className="space-y-2">
              <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">BrooksData API Key</label>
              <input
                type="password"
                value={settings["BROOKSDATA_API_KEY"] || settings["SUPPLIER_API_KEY"] || ""}
                onChange={(e) => setSettings({ ...settings, BROOKSDATA_API_KEY: e.target.value })}
                className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
                placeholder="Enter your BrooksData API key"
              />
              <p className="text-[10px] text-muted-foreground">Your secret API key for BrooksData.</p>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">BrooksData API Base URL</label>
              <input
                type="text"
                value={settings["BROOKSDATA_API_BASE"] || settings["SUPPLIER_API_BASE"] || ""}
                onChange={(e) => setSettings({ ...settings, BROOKSDATA_API_BASE: e.target.value })}
                className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
                placeholder="https://myspaceserver.com/api"
              />
              <p className="text-[10px] text-muted-foreground">Leave blank to use default: https://myspaceserver.com/api</p>
            </div>
          </div>
        )}
      </div>

      <div className="glass p-8 rounded-3xl border border-border/50 shadow-sm space-y-6">
        <div className="flex items-center space-x-3 text-blue-600 mb-2">
            <ShieldCheck className="h-5 w-5" />
            <h2 className="text-xl font-bold font-outfit">Payment Gateway (Paystack)</h2>
        </div>
        
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">Paystack Secret Key</label>
            <input 
              type="password"
              value={settings["PAYSTACK_SECRET_KEY"] || ""}
              onChange={(e) => setSettings({...settings, PAYSTACK_SECRET_KEY: e.target.value})}
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
              placeholder="sk_live_..."
            />
            <p className="text-[10px] text-muted-foreground">Used for Paystack checkout initialization, payment verification, and webhooks.</p>
          </div>
        </div>
      </div>

      <div className="glass p-8 rounded-3xl border border-border/50 shadow-sm space-y-6">
        <div className="flex items-center space-x-3 text-green-600 mb-2">
            <ShieldCheck className="h-5 w-5" />
            <h2 className="text-xl font-bold font-outfit">Payment Gateway (Moolre)</h2>
        </div>
        
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">Moolre Username</label>
                <input 
                    type="text"
                    value={settings["NEXT_PUBLIC_MOOLRE_USERNAME"] || ""}
                    onChange={(e) => setSettings({...settings, NEXT_PUBLIC_MOOLRE_USERNAME: e.target.value})}
                    className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
                    placeholder="e.g. jeilinks"
                />
            </div>
            <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">Public Key</label>
                <input 
                    type="text"
                    value={settings["NEXT_PUBLIC_MOOLRE_PUBLIC_KEY"] || ""}
                    onChange={(e) => setSettings({...settings, NEXT_PUBLIC_MOOLRE_PUBLIC_KEY: e.target.value})}
                    className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
                    placeholder="pub_live_..."
                />
            </div>
            <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">Account Number</label>
                <input 
                    type="text"
                    value={settings["NEXT_PUBLIC_MOOLRE_ACCOUNT_NUMBER"] || ""}
                    onChange={(e) => setSettings({...settings, NEXT_PUBLIC_MOOLRE_ACCOUNT_NUMBER: e.target.value})}
                    className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
                    placeholder="e.g. 123456789"
                />
            </div>
            <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">Secret Key (Webhooks)</label>
                <input 
                    type="password"
                    value={settings["MOOLRE_SECRET_KEY"] || ""}
                    onChange={(e) => setSettings({...settings, MOOLRE_SECRET_KEY: e.target.value})}
                    className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
                    placeholder="sec_live_..."
                />
            </div>
          </div>
        </div>
      </div>

      <div className="glass p-8 rounded-3xl border border-border/50 shadow-sm space-y-6">
        <div className="flex items-center space-x-3 text-whatsapp mb-2">
            <MessageCircle className="h-5 w-5" />
            <h2 className="text-xl font-bold font-outfit">Community & Support</h2>
        </div>
        
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">Admin Support WhatsApp</label>
            <input 
              type="text"
              value={settings["SUPPORT_WHATSAPP"] || ""}
              onChange={(e) => setSettings({...settings, SUPPORT_WHATSAPP: e.target.value})}
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
              placeholder="23324XXXXXXX"
            />
            <p className="text-[10px] text-muted-foreground">Include country code without '+'.</p>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">Public WhatsApp Channel Link</label>
            <input 
              type="text"
              value={settings["PUBLIC_WHATSAPP_URL"] || ""}
              onChange={(e) => setSettings({...settings, PUBLIC_WHATSAPP_URL: e.target.value})}
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
              placeholder="https://whatsapp.com/channel/..."
            />
            <p className="text-[10px] text-muted-foreground">This is shown to all users on their dashboard.</p>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">Agent Community WhatsApp Group (Private)</label>
            <input 
              type="text"
              value={settings["WHATSAPP_CHANNEL_URL"] || ""}
              onChange={(e) => setSettings({...settings, WHATSAPP_CHANNEL_URL: e.target.value})}
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
              placeholder="https://chat.whatsapp.com/..."
            />
            <p className="text-[10px] text-muted-foreground">Only shown to agents after they upgrade.</p>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">Agent Subscription Fee (GHS)</label>
            <input 
              type="number"
              min="0"
              step="0.01"
              value={settings["AGENT_UPGRADE_FEE"] || ""}
              onChange={(e) => setSettings({...settings, AGENT_UPGRADE_FEE: e.target.value})}
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
              placeholder="0 (Free)"
            />
            <p className="text-[10px] text-muted-foreground">Set to 0 to let users become agents for free, or enter a GHS amount to charge a fee.</p>
          </div>
        </div>
      </div>

      {/* MTN AFA Registration Settings */}
      <div className="glass p-8 rounded-3xl border border-border/50 shadow-sm space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold font-outfit">MTN AFA Registration (JustBuyGH)</h2>
            <p className="text-xs text-muted-foreground">
              Configure pricing and availability for automated AFA registrations (supplier cost: GHS 9.50).
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              setSettings({
                ...settings,
                AFA_ENABLED: settings["AFA_ENABLED"] === "false" ? "true" : "false",
              })
            }
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${
              settings["AFA_ENABLED"] !== "false" ? "bg-amber-500" : "bg-gray-200"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                settings["AFA_ENABLED"] !== "false" ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">
              Retail Price (GHS)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={settings["AFA_USER_PRICE"] ?? "15"}
              onChange={(e) => setSettings({ ...settings, AFA_USER_PRICE: e.target.value })}
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
              placeholder="15"
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-green-600">
              Agent Price (GHS)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={settings["AFA_AGENT_PRICE"] ?? "12"}
              onChange={(e) => setSettings({ ...settings, AFA_AGENT_PRICE: e.target.value })}
              className="w-full bg-background border border-green-500/30 rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-green-500 outline-none font-bold text-green-700"
              placeholder="12"
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">
              Supplier Cost (GHS)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={settings["AFA_SUPPLIER_COST"] ?? "9.50"}
              onChange={(e) => setSettings({ ...settings, AFA_SUPPLIER_COST: e.target.value })}
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
              placeholder="9.50"
            />
          </div>
        </div>
      </div>

      {/* Network Toggles */}
      <div className="glass p-8 rounded-3xl border border-border/50 shadow-sm space-y-6">
        <div className="flex items-center space-x-3 text-purple-500 mb-2">
            <Network className="h-5 w-5" />
            <h2 className="text-xl font-bold font-outfit">Network Configuration</h2>
        </div>
        
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="flex items-center justify-between bg-background border rounded-xl px-4 py-3">
              <span className="text-sm font-semibold text-muted-foreground">MTN</span>
              <button 
                onClick={() => setSettings({...settings, NETWORK_MTN_ENABLED: settings["NETWORK_MTN_ENABLED"] === "false" ? "true" : "false"})}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${settings["NETWORK_MTN_ENABLED"] !== "false" ? "bg-mtn" : "bg-gray-200"}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settings["NETWORK_MTN_ENABLED"] !== "false" ? "translate-x-6" : "translate-x-1"}`} />
              </button>
            </div>
            <div className="flex items-center justify-between bg-background border rounded-xl px-4 py-3">
              <span className="text-sm font-semibold text-muted-foreground">AirtelTigo</span>
              <button 
                onClick={() => setSettings({...settings, NETWORK_AIRTELTIGO_ENABLED: settings["NETWORK_AIRTELTIGO_ENABLED"] === "false" ? "true" : "false"})}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${settings["NETWORK_AIRTELTIGO_ENABLED"] !== "false" ? "bg-airteltigo" : "bg-gray-200"}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settings["NETWORK_AIRTELTIGO_ENABLED"] !== "false" ? "translate-x-6" : "translate-x-1"}`} />
              </button>
            </div>
            <div className="flex items-center justify-between bg-background border rounded-xl px-4 py-3">
              <span className="text-sm font-semibold text-muted-foreground">Telecel</span>
              <button 
                onClick={() => setSettings({...settings, NETWORK_TELECEL_ENABLED: settings["NETWORK_TELECEL_ENABLED"] === "false" ? "true" : "false"})}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${settings["NETWORK_TELECEL_ENABLED"] !== "false" ? "bg-telecel" : "bg-gray-200"}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settings["NETWORK_TELECEL_ENABLED"] !== "false" ? "translate-x-6" : "translate-x-1"}`} />
              </button>
            </div>
            <div className="flex items-center justify-between bg-background border rounded-xl px-4 py-3">
              <span className="text-sm font-semibold text-muted-foreground">Glo</span>
              <button 
                onClick={() => setSettings({...settings, NETWORK_GLO_ENABLED: settings["NETWORK_GLO_ENABLED"] === "false" ? "true" : "false"})}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${settings["NETWORK_GLO_ENABLED"] !== "false" ? "bg-glo" : "bg-gray-200"}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settings["NETWORK_GLO_ENABLED"] !== "false" ? "translate-x-6" : "translate-x-1"}`} />
              </button>
            </div>
            <div className="flex items-center justify-between bg-background border rounded-xl px-4 py-3">
              <span className="text-sm font-semibold text-muted-foreground">Special Offers</span>
              <button 
                onClick={() => setSettings({...settings, NETWORK_SPECIAL_OFFERS_ENABLED: settings["NETWORK_SPECIAL_OFFERS_ENABLED"] === "false" ? "true" : "false"})}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${settings["NETWORK_SPECIAL_OFFERS_ENABLED"] !== "false" ? "bg-orange-500" : "bg-gray-200"}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settings["NETWORK_SPECIAL_OFFERS_ENABLED"] !== "false" ? "translate-x-6" : "translate-x-1"}`} />
              </button>
            </div>
          </div>
          <p className="text-[10px] text-muted-foreground">Toggle to hide or show specific network bundles globally across the platform.</p>
        </div>
      </div>

      <div className="glass p-8 rounded-3xl border border-border/50 shadow-sm space-y-6">
        <div className="flex items-center space-x-3 text-blue-500 mb-2">
            <Bell className="h-5 w-5" />
            <h2 className="text-xl font-bold font-outfit">Push Notifications (OneSignal)</h2>
        </div>
        
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">OneSignal App ID</label>
            <input 
              type="text"
              value={settings["NEXT_PUBLIC_ONESIGNAL_APP_ID"] || ""}
              onChange={(e) => setSettings({...settings, NEXT_PUBLIC_ONESIGNAL_APP_ID: e.target.value})}
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">OneSignal REST API Key</label>
            <input 
              type="password"
              value={settings["ONESIGNAL_REST_API_KEY"] || ""}
              onChange={(e) => setSettings({...settings, ONESIGNAL_REST_API_KEY: e.target.value})}
              className="w-full bg-background border rounded-xl px-4 py-3 text-sm focus:ring-1 focus:ring-primary outline-none"
              placeholder="os_v2_app_..."
            />
          </div>
        </div>
      </div>

      <button

        onClick={handleSave}
        disabled={isSaving}
        className="flex items-center space-x-2 bg-primary text-primary-foreground px-8 py-4 rounded-2xl font-bold hover:brightness-110 active:scale-95 transition-all shadow-xl shadow-primary/20 disabled:opacity-50"
      >
        <Save className="h-5 w-5" />
        <span>{isSaving ? "Saving Settings..." : "Save All Settings"}</span>
      </button>

      <div className="p-4 bg-yellow-50 border border-yellow-100 rounded-2xl flex items-start space-x-3">
          <Zap className="h-5 w-5 text-yellow-600 mt-0.5" />
          <p className="text-xs text-yellow-700 leading-relaxed">
              <strong>Warning:</strong> Changing these settings will immediately affect order fulfillment. Ensure all keys are correct and active before saving.
          </p>
      </div>
    </div>
  );
}
