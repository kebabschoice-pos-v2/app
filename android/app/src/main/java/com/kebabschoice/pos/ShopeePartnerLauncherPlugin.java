package com.kebabschoice.pos;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * ShopeePartnerLauncher - 1 tap langsung membuka layar utama aplikasi Shopee Partner
 * (com.shopeepay.merchant.id) untuk cek mutasi QRIS masuk.
 *
 * JS: ShopeePartnerLauncher.openShopeePartner({ fallbackToStore?: boolean })
 *   -> { opened: true, package: "com.shopeepay.merchant.id" }
 *   -> { opened: false, reason: "not_installed", storeOpened: boolean }
 */
@CapacitorPlugin(name = "ShopeePartnerLauncher")
public class ShopeePartnerLauncherPlugin extends Plugin {

    static final String SHOPEE_PARTNER = "com.shopeepay.merchant.id";

    @PluginMethod
    public void openShopeePartner(PluginCall call) {
        boolean fallbackToStore = Boolean.TRUE.equals(call.getBoolean("fallbackToStore", false));
        PackageManager pm = getContext().getPackageManager();

        Intent intent = pm.getLaunchIntentForPackage(SHOPEE_PARTNER);
        if (intent != null) {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                getContext().startActivity(intent);
                JSObject ret = new JSObject();
                ret.put("opened", true);
                ret.put("package", SHOPEE_PARTNER);
                call.resolve(ret);
                return;
            } catch (Exception ignored) {
                // Lanjut ke fallback di bawah
            }
        }

        JSObject ret = new JSObject();
        ret.put("opened", false);
        ret.put("reason", "not_installed");
        ret.put("storeOpened", fallbackToStore && openPlayStore());
        call.resolve(ret);
    }

    @PluginMethod
    public void isInstalled(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        JSObject ret = new JSObject();
        ret.put("installed", pm.getLaunchIntentForPackage(SHOPEE_PARTNER) != null);
        call.resolve(ret);
    }

    private boolean openPlayStore() {
        try {
            startView("market://details?id=" + SHOPEE_PARTNER);
            return true;
        } catch (ActivityNotFoundException e) {
            try {
                startView("https://play.google.com/store/apps/details?id=" + SHOPEE_PARTNER);
                return true;
            } catch (Exception ignored) {
                return false;
            }
        } catch (Exception ignored) {
            return false;
        }
    }

    private void startView(String url) {
        Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(view);
    }
}
