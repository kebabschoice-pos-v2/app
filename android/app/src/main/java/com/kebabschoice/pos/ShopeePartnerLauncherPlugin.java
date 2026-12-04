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
 * ShopeePartnerLauncher — 1 tap langsung membuka HALAMAN UTAMA aplikasi Shopee Partner Merchant.
 *
 * JS: ShopeePartnerLauncher.openShopeePartner()
 *   -> { opened: true } atau { opened: false, reason: "not_installed" }
 */
@CapacitorPlugin(name = "ShopeePartnerLauncher")
public class ShopeePartnerLauncherPlugin extends Plugin {

    static final String SHOPEE_PARTNER = "com.shopeepay.merchant.id";

    @PluginMethod
    public void openShopeePartner(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        Intent intent = pm.getLaunchIntentForPackage(SHOPEE_PARTNER);
        if (intent != null) {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                getContext().startActivity(intent);
                JSObject ret = new JSObject();
                ret.put("opened", true);
                call.resolve(ret);
                return;
            } catch (Exception ignored) {
                // Lanjut ke fallback Play Store
            }
        }

        try {
            Intent market = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + SHOPEE_PARTNER));
            market.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(market);
            JSObject ret = new JSObject();
            ret.put("opened", false);
            ret.put("reason", "not_installed");
            ret.put("playStoreOpened", true);
            call.resolve(ret);
            return;
        } catch (ActivityNotFoundException e) {
            try {
                Intent web = new Intent(
                    Intent.ACTION_VIEW,
                    Uri.parse("https://play.google.com/store/apps/details?id=" + SHOPEE_PARTNER)
                );
                web.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(web);
                JSObject ret = new JSObject();
                ret.put("opened", false);
                ret.put("reason", "not_installed");
                ret.put("playStoreOpened", true);
                call.resolve(ret);
            } catch (Exception ignored) {
                JSObject ret = new JSObject();
                ret.put("opened", false);
                ret.put("reason", "not_installed");
                call.resolve(ret);
            }
        }
    }

    @PluginMethod
    public void isInstalled(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        JSObject ret = new JSObject();
        ret.put("installed", pm.getLaunchIntentForPackage(SHOPEE_PARTNER) != null);
        call.resolve(ret);
    }
}
